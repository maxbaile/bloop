# Sleep-stage model: status and next steps

Bloop estimates sleep stages from a wrist strap. It has no EEG: stages are a best guess from heart rate and
movement, never a measurement of brain activity. This page says how good the guess is today, what is wrong with it
and how it is being improved.

## The model in this repository

A softmax over 20 features per 30 s epoch, smoothed by a hidden-Markov transition matrix
(`src/lib/analytics/sleep.ts`). It was fitted on 55 nights from two open PhysioNet datasets: 31 nights scored from
laboratory polysomnography (sleep-accel) and 24 scored from an EEG headband (bidsleep).

**It is not optimal.** Scored on the 31 laboratory nights with `tools/psg/eval.ts`:

- It announces about 44 % more deep sleep than the laboratory found. Its deep share was set on purpose close to what
  WHOOP reports, which is higher than polysomnography. That was a poor choice of reference.
- About half of the epochs it calls deep are deep in the laboratory scoring; most of the others are light sleep. This
  holds through the night, not only at its start.
- It often finds deep sleep right at sleep onset, where the laboratory finds none, and misses the little that is left
  after the fifth hour.
- The script that fitted its weights was not kept, so they cannot be reproduced from this repository.

Read deep and REM minutes as estimates, and prefer trends over single nights.

There is a ceiling. Human experts scoring the same polysomnography agree at κ ≈ 0.76 overall and ≈ 0.57 on deep
sleep ([Lee et al. 2022](https://pubmed.ncbi.nlm.nih.gov/34310277/)), and a wrist sensor sees much less than they do.

## What the next model should do

1. Match the stage shares of laboratory polysomnography, not those of another wearable.
2. Say "light" when the signals are not clear enough for deep or REM.
3. Use what happens around each epoch, not only the epoch itself.
4. Be reproducible: the training code is published, and scores come from sleepers the model never saw.

Heart rate variability is not on this list. The strap provides it, but in our trials on two datasets with beat-to-beat
intervals (DREAMT and the open [BOAS](https://openneuro.org/datasets/ds005555)) it brought no gain we could tell from
chance.

## DREAMT

[DREAMT](https://physionet.org/content/dreamt/) (Duke University, PhysioNet) holds 100 laboratory nights: an Empatica E4
wristband worn during polysomnography, with stages scored by technicians every 30 s. It serves as an exam: the model in
this repository was not trained on it. It reaches κ 0.23 there, and calls 22 % of the recording deep sleep where the
laboratory found 3 %. In trials, training on DREAMT as well did not help on healthy sleepers.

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
- Song T., Zhang Y., Zhou Z., Dutta J. *A Multi-Night Instantaneous Heart Rate and Accelerometry Dataset with EEG Sleep
  Stage Labels* (bidsleep, version 1.0.1). PhysioNet, 2026. [doi:10.13026/rees-1092](https://doi.org/10.13026/rees-1092),
  ODC-By 1.0.
- Wang K., Yang J., Shetty A., Dunn J. *DREAMT: Dataset for Real-time sleep stage EstimAtion using Multisensor wearable
  Technology* (version 2.2.0). PhysioNet, 2026. [doi:10.13026/3f7y-2d80](https://doi.org/10.13026/3f7y-2d80).
  RRID:SCR_007345.
- Wang K. et al. Proceedings of the Conference on Health, Inference, and Learning (CHIL), PMLR 248:380–396, 2024.
- Pollard et al. PhysioNet. Nature Health, 2026.
  [doi:10.1038/s44360-026-00096-z](https://doi.org/10.1038/s44360-026-00096-z).
