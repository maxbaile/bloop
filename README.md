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
- **Handshake une seule fois par connexion** : le renvoyer pendant une synchro bloque le bracelet.

## Algorithmes (estimations transparentes)

| Score | Méthode |
|---|---|
| Sommeil | Actigraphie (immobilité du vecteur gravité) + confirmation FC ; phases par percentiles FC / RMSSD / mouvement |
| Performance sommeil | Sommeil obtenu ÷ besoin (base + dette + effort de la veille) |
| Recovery | z-scores vs ta base 30 j : VFC 60 %, FC repos 20 %, sommeil 15 % → logistique 0–100. Calibrage 4 nuits |
| Strain | TRIMP d'Edwards sur %FC de réserve (+ activité légère), échelle log 0–21 |
| Calories | Keytel (2005) à l'effort, Mifflin–St Jeor au repos |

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
Ces dépôts n'ont pas de licence : Bloop est une réécriture indépendante à partir des faits du protocole et des méthodes publiées.
