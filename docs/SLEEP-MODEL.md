# Sleep-stage model: method and limits

Bloop estimates sleep stages from a wrist strap. It has no EEG: stages are a best guess from heart rate and
movement, never a measurement of brain activity. This page says how the guess is made and how good it is.

## The model

A small neural network over 87 features per 30 s epoch, smoothed by a hidden-Markov transition matrix
(`src/lib/analytics/sleep.ts`, weights in `sleep-model.ts`). The features describe heart rate relative to its recent
level, its variability, wrist movement, the position in the night, and the same signals 10 and 30 minutes before and
after the epoch.

It is trained on 31 nights scored by technicians from laboratory polysomnography (sleep-accel), worn with an Apple
Watch. Its stage shares are set to those of the laboratory, not to those of another wearable. Training and scoring
scripts: [tools/psg](../tools/psg/README.md).

The transitions smooth short awakenings away, so a rule puts them back: 12 s of wrist movement or more in an epoch with
a heart rate at least 3 bpm above that of the minutes before. Without it 20 % of the awakenings are found. The two
thresholds were chosen on the same nights. 78 % of the epochs it adds are awake in the laboratory scoring; at 8 s the
rule finds more awakenings (47 %) but only 56 % of what it adds is right.

## How good it is

On the 31 laboratory nights, each person scored by models that never saw them:

- Cohen's κ 0.52 (95 % interval 0.46–0.57), 70 % agreement. The previous model reached 0.44.
- Minutes asleep: 19 off per night on average.
- Awakenings: 36 % are found. About half of the time called awake is sleep in
  the laboratory scoring.
- Deep sleep: 14 % of the recording, as in the laboratory, but 26 minutes off per night on average. 63 % of the epochs
  it calls deep are deep in the laboratory scoring.
- REM: 30 minutes off per night on average.

Read deep and REM minutes as estimates, and prefer trends over single nights.

There is a ceiling. Human experts scoring the same polysomnography agree at κ ≈ 0.76 overall and ≈ 0.57 on deep
sleep ([Lee et al. 2022](https://pubmed.ncbi.nlm.nih.gov/34310277/)), and a wrist sensor sees much less than they do.

## Limits

- 31 nights are few, and the features and settings were chosen on them: the scores are somewhat optimistic.
- The strap is not the watch of the dataset. Training includes altered copies of the movement signal to allow for it,
  but the strap itself was never compared with polysomnography.
- The dataset has no nap. Short sleeps cut out of the nights stand in for them, so nap stages are less certain.
  Naps under 20 minutes are not detected.
- Heart rate variability is not used. The strap provides it, but in our trials on two datasets with beat-to-beat
  intervals (DREAMT and the open [BOAS](https://openneuro.org/datasets/ds005555)) it brought no gain we could tell
  from chance.

## DREAMT

[DREAMT](https://physionet.org/content/dreamt/) (Duke University, PhysioNet) holds 100 laboratory nights: an Empatica E4
wristband worn during polysomnography, with stages scored by technicians every 30 s. It serves as an exam: the model was never trained on it. On these patients it reaches κ 0.33, against
0.23 for the previous model, and calls 10 % of the recording deep sleep where the laboratory found 3 % (22 % before).
In trials, training on DREAMT as well did not help on healthy sleepers.

Its participants are patients of a sleep-disorders laboratory, 56 years old on average, many with sleep apnea. They
are not typical of every user, so results on DREAMT are reported separately from those on healthy sleepers.

### Access

DREAMT is a restricted-access resource. To use it:

1. Create a PhysioNet account and open the [DREAMT page](https://physionet.org/content/dreamt/).
2. Read and sign the PhysioNet Restricted Health Data Use Agreement 1.5.0.
3. Download the files with your own account. Only `data_64Hz/` (wristband signals and stages, about 14 GB) is needed.

### Rules this project follows

- The data stays on the computer of the person who signed the agreement, outside this repository. No file, extract or
  per-participant value is committed, attached to an issue or sent to an online service.
- Nobody tries to identify a participant.
- The data is used for research on sleep staging only.
- Only aggregate results are published, with the code that produced them.
- **No model trained on DREAMT is published here.** The agreement does not say whether trained weights may be shared, so
  the models in this repository are trained on open data only.

## References

- Walch O. et al. *Sleep stage prediction with raw acceleration and photoplethysmography heart rate data derived from
  a consumer wearable device.* Sleep, 2019. [Dataset](https://physionet.org/content/sleep-accel/1.0.0/), ODC-By 1.0.
- Wang K., Yang J., Shetty A., Dunn J. *DREAMT: Dataset for Real-time sleep stage EstimAtion using Multisensor wearable
  Technology* (version 2.2.0). PhysioNet, 2026. [doi:10.13026/3f7y-2d80](https://doi.org/10.13026/3f7y-2d80).
  RRID:SCR_007345.
- Wang K. et al. Proceedings of the Conference on Health, Inference, and Learning (CHIL), PMLR 248:380–396, 2024.
- Pollard et al. PhysioNet. Nature Health, 2026.
  [doi:10.1038/s44360-026-00096-z](https://doi.org/10.1038/s44360-026-00096-z).
