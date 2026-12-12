# Bloop

Compagnon **100 % hors ligne** pour bracelet WHOOP 4.0, en React Native / Expo.
Le système de [NOOP](https://github.com/muftiarfan/noop) (Bluetooth direct, données locales, calculs sur l'appareil),
avec une expérience épurée : trois cadrans (Sommeil, Recovery, Strain), des détails en un tap, rien de plus.

> Projet indépendant, non affilié à WHOOP, Inc. Pas un dispositif médical : tous les scores sont des estimations.

## Démarrer

Le Bluetooth demande un **development build sur un vrai iPhone** (ni Expo Go, ni simulateur).
Le mode démo, lui, tourne partout.

```bash
bun install
bunx expo run:ios --device        # build local (Xcode) sur l'iPhone branché
# ou : bunx eas-cli build --profile development --platform ios
bun test src/lib                  # tests protocole + algorithmes
bunx tsc --noEmit && bunx expo lint
```

**Apple Santé et compte Apple gratuit** : le profil générique (« wildcard ») de l'équipe gratuite refuse
HealthKit. Il faut une fois laisser Xcode créer un profil propre à `app.bloop.companion` :

```bash
cd ios && xcodebuild -workspace Bloop.xcworkspace -scheme Bloop -configuration Release \
  -destination id=<UDID> -allowProvisioningUpdates -allowProvisioningDeviceRegistration build
xcrun devicectl device install app --device <UDID> <DerivedData>/Build/Products/Release-iphoneos/Bloop.app
```

Avant d'appairer : ferme l'app officielle (ou NOOP) sur le téléphone. Le bracelet ne parle qu'à un appareil à la fois.

## Architecture

```
modules/whoop-ble/          Module natif Swift (CoreBluetooth) : scan, connexion, notify, write. Rien d'autre.
src/lib/protocol/           Protocole WHOOP 4.0 en TS pur : CRC8/CRC32, trames, réassemblage, décodage, commandes sûres
src/lib/ble/                Cycle de vie : bond → handshake → synchro historique (safe-trim) → keep-alive
src/lib/db/                 SQLite (expo-sqlite) : flux bruts 1 Hz + résultats journaliers
src/lib/analytics/          Algorithmes purs : HRV, sommeil + phases, Recovery, Strain, calories, activités
src/lib/demo/               Simulateur physiologique : le mode démo passe par le vrai moteur d'analyse
src/app/                    Écrans (Expo Router)
tools/                      Capture Mac en lecture seule + décodage, pour valider sur de vraies trames
```

Flux : bracelet → `WhoopBle` (octets base64) → `Reassembler` → `parseFrame` → SQLite → `analyzeDay` → écrans.

### Invariants importants

- **Safe-trim** : un bloc d'historique n'est acquitté (ce qui autorise le bracelet à l'effacer) qu'**après** écriture en base.
- **Commandes destructives impossibles** : `commandFrame` refuse tout opcode hors liste blanche (pas de FORCE_TRIM, REBOOT, DFU…).
- **Bloc corrompu jamais acquitté** : une trame d'historique au CRC faux bloque l'acquittement du bloc (renvoyé à la synchro suivante) ; un enregistrement d'un format inconnu est gardé brut (`raw_frame`) avant l'acquittement.
- **Handshake une seule fois par connexion** : le renvoyer pendant une synchro bloque le bracelet.

## Algorithmes (estimations transparentes)

| Score | Méthode |
|---|---|
| Sommeil | Actigraphie (immobilité du vecteur gravité) + confirmation FC ; éveil immobile au lit (FC > 120 % de la FC de sommeil) retiré en début et fin de nuit ; nuit ≥ 3 h, sinon sieste ; une nuit n'est analysée que 15 min après sa fin ; phases par percentiles FC / RMSSD / mouvement |
| Performance sommeil | Comme WHOOP, un composite : heures vs besoin (sommeil de la nuit ÷ besoin) 60 %, régularité 15 %, efficacité 15 %, stress pendant le sommeil 10 % (pondérations de Bloop, non publiées par WHOOP). Optimal ≥ 85 %, suffisant 70–84 % (seuils courants, non confirmés) |
| Besoin de sommeil | Base (profil ; après 14 nuits, moitié profil, moitié médiane des nuits sans alarme) + effort de la veille + dette − siestes depuis la dernière nuit |
| Régularité | Même état (endormi / éveillé) à la même heure sur les 4 derniers jours, par tranches de 15 min, siestes comprises (créneaux tous éveillés exclus). Optimal ≥ 90 % |
| VFC de la nuit | RMSSD sur des fenêtres de 5 min glissant de 30 s sur le sommeil (éveils exclus), moyenne pondérée vers le sommeil profond (×3) et la fin de nuit (×2), fenêtres aberrantes écartées (Tukey sur log RMSSD) |
| Corrections | Déplacer, ajouter ou supprimer un sommeil : stockées sur des créneaux (table `sleep_edit`), elles priment sur la détection ; la journée est recalculée sur le nouveau créneau |
| Recovery | z-scores vs ta base 30 j : VFC 60 %, FC repos 20 %, sommeil 15 % → logistique 0–100. Calibrage 4 nuits |
| Strain | TRIMP d'Edwards sur %FC de réserve (+ activité légère), échelle log 0–21 |
| Calories | Keytel (2005) à l'effort, Mifflin–St Jeor au repos |
| Stress (0–3) | Par tranche de 5 min : FC vs FC de repos (+12 bpm ≈ 1) et VFC vs ta base (log₂, moitié ≈ 1,5), hors mouvement et effort (> 50 % FC de réserve). Nécessite au moins une nuit |
| Qualité des R-R | Le 4.0 mesure les battements optiquement. Mesuré sur un vrai bracelet en journée : R-R présents sur ~25 % des secondes, et seuls ~14 % à moins de 10 bpm de la FC du bracelet (battements ratés ou inventés par le mouvement). Bloop ne garde que les R-R à ±25 % de la FC de la même seconde, et les stocke dans leur ordre d'arrivée (clé `ts, seq`). La VFC (RMSSD) ne compare que des battements réellement consécutifs : un battement retiré ou un trou dans le temps coupe la série |
| R-R en direct | Le profil cardio standard (0x2A37) du 4.0 n'envoie jamais de R-R. Bloop active le flux temps réel du bracelet (`TOGGLE_REALTIME_HR`, paquets type 40 : FC octet 12, nombre de R-R octet 13, 4 emplacements) seulement quand l'app est au premier plan, et impose l'état à chaque connexion (le bracelet le garde d'une session à l'autre) |
| Diagnostic | Batterie iPhone et bracelet, conso %/h sur la dernière décharge, liaison, synchros (enregistrements, % FC, R-R/s), R-R en direct reçus/gardés. Relevé toutes les 5 min, gardé 14 jours (table `metric`) |
| Respiration | Arythmie sinusale : fréquence dominante du tachogramme R-R (0,1–0,45 Hz) par fenêtre de 2 min de sommeil, médiane de la nuit |
| Température cutanée | Registre brut du 4.0 (décalage propre à chaque bracelet) : seul l'écart à ta base compte, 0,05 °C par unité (provisoire) |
| Moniteur de santé | FC repos, VFC, respiration, température vs tes 30 nuits : norme = moyenne ± max(1,5 σ, plancher), après 4 nuits. SpO₂ non affichée : pas de conversion connue |
| Apple Santé | Écriture seule : FC par minute, sommeil par phases, séances, FC repos / respiration par nuit. La VFC n'est pas envoyée : Santé n'a qu'un type SDNN, Bloop mesure un RMSSD. Chaque envoi remplace les échantillons de Bloop dans sa fenêtre (filtrés par source) : pas de doublons |
| Journal | Écart moyen de Recovery entre jours « oui » et « non » pour chaque comportement, dès 3 réponses de chaque côté |

## Réveil intelligent

L'alarme **du bracelet** (`SET_ALARM_TIME`, corps de 9 octets sur le 4.0) est programmée à l'heure de réveil : elle vibre
même si le téléphone est loin ou l'app fermée. Sur un vrai bracelet (41.17.4.0), la relecture `GET_ALARM_TIME` renvoie
l'heure programmée et l'exécution se signale par l'événement 100 (fin de vibration) environ 24 s après.

Trois modes : heure exacte, sommeil léger (ci-dessous) et objectif de sommeil (Pic 100 %, Performance 85 %, Minimum 75 %
du besoin de la nuit) : dans la fenêtre (30 à 90 min avant), Bloop relit toutes les 5 min le sommeil déjà synchronisé et
réveille dès l'objectif atteint, en sommeil léger ou au plus tard 10 min après. Mêmes commandes que l'alarme intelligente.

Tant que le téléphone reste connecté, Bloop surveille la FC dans la fenêtre choisie (15 à 45 min avant) : quand la FC
médiane des 3 dernières minutes dépasse le plancher de la dernière heure de 8 bpm ou 15 % (sommeil léger, paradoxal,
micro-éveil), il déplace l'alarme du bracelet à dans 20 s : c'est la vraie alarme, bien plus forte qu'un motif de
vibration. Dès qu'elle a sonné (événement 100), l'heure prévue est reprogrammée en secours jusqu'à ce que tu ouvres l'app.

En arrière-plan, iOS peut retenir les minuteurs JavaScript très longtemps (un délai de 3 s a duré 42 min une nuit) :
tout ce qui touche au réveil est déclenché par le flux de battements et les événements du bracelet, pas par un minuteur.

SpO₂, température cutanée et fréquence respiratoire arrivent en valeurs ADC brutes. Leur conversion n'est pas publique,
donc elles sont décodées mais pas encore affichées.

## Valider le décodeur sur ton bracelet (Mac)

```bash
python3 -m venv .venv && .venv/bin/pip install bleak
.venv/bin/python tools/capture.py --seconds 60   # lecture seule : n'acquitte jamais → l'historique reste sur le bracelet
bun tools/decode-capture.ts capture.jsonl
```

## Crédits

Protocole documenté par la communauté : `johnmiddleton12/my-whoop` (4.0), `b-nnett/goose` (5.0), NOOP.
NOOP est sous licence PolyForm Noncommercial 1.0.0. Bloop ne reprend pas son code : c'est une réécriture indépendante
à partir des faits du protocole (documentés et vérifiés sur un vrai bracelet) et de méthodes scientifiques publiées.

Le modèle des phases de sommeil est entraîné sur deux jeux de données PhysioNet sous licence ODC-By 1.0 :
« Motion and heart rate from a wrist-worn wearable and labeled sleep from polysomnography » (Walch et al., 2019)
et « bidsleep » (Song et al.). Les données ne sont pas incluses dans l'app, seuls les poids du modèle le sont.
