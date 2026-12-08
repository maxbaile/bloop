#!/usr/bin/env python3
"""
READ-ONLY capture of a WHOOP 4.0 strap from a Mac, to validate Bloop's decoder on real frames.

What it does:
  - connects, subscribes to every notify channel (+ standard HR 0x2A37),
  - sends only harmless queries: GET_BATTERY_LEVEL, GET_HELLO, REPORT_VERSION_INFO, GET_CLOCK,
    GET_DATA_RANGE, then SEND_HISTORICAL_DATA,
  - NEVER sends HISTORICAL_DATA_RESULT (the ack that lets the strap delete history), and never
    sends SET_CLOCK or any destructive opcode. The strap therefore keeps all its data: it will
    simply stall after the first chunk, which is all we need to check decoding.

Usage:
  python3 -m venv .venv && .venv/bin/pip install bleak
  .venv/bin/python tools/capture.py --seconds 60 --out capture.jsonl

Make sure the strap is NOT connected to the official app (or Bloop) on your phone during the
capture: it only talks to one central at a time. macOS may ask Terminal for Bluetooth access.
"""
import argparse
import asyncio
import json
import time
import zlib

from bleak import BleakClient, BleakScanner

SERVICE = "61080001-8d6d-82b8-614a-1c8cb0f8dcc6"
CMD_WRITE = "61080002-8d6d-82b8-614a-1c8cb0f8dcc6"
NOTIFY = {
    "61080003-8d6d-82b8-614a-1c8cb0f8dcc6": "cmd",
    "61080004-8d6d-82b8-614a-1c8cb0f8dcc6": "event",
    "61080005-8d6d-82b8-614a-1c8cb0f8dcc6": "data",
    "00002a37-0000-1000-8000-00805f9b34fb": "hr",
    "00002a19-0000-1000-8000-00805f9b34fb": "battery",
}

# Whitelist: read-only queries only.
SAFE = {
    "GET_BATTERY_LEVEL": 26,
    "GET_HELLO_HARVARD": 35,
    "REPORT_VERSION_INFO": 7,
    "GET_CLOCK": 11,
    "GET_DATA_RANGE": 34,
    "SEND_HISTORICAL_DATA": 22,
}


def crc8(data: bytes) -> int:
    crc = 0
    for b in data:
        crc ^= b
        for _ in range(8):
            crc = ((crc << 1) ^ 0x07) & 0xFF if crc & 0x80 else (crc << 1) & 0xFF
    return crc


def frame(cmd: int, seq: int, payload: bytes) -> bytes:
    assert cmd in SAFE.values(), "refusing non-whitelisted command"
    inner = bytes([35, seq & 0xFF, cmd]) + payload
    length = (len(inner) + 4).to_bytes(2, "little")
    return b"\xaa" + length + bytes([crc8(length)]) + inner + zlib.crc32(inner).to_bytes(4, "little")


def is_strap(d, ad) -> bool:
    uuids = [u.lower() for u in (ad.service_uuids or [])]
    name = (ad.local_name or d.name or "").upper()
    return SERVICE in uuids or "WHOOP" in name


async def scan_only():
    """List nearby advertisers (no connection) to check the strap is visible."""
    found = await BleakScanner.discover(timeout=15, return_adv=True)
    for d, ad in sorted(found.values(), key=lambda x: -(x[1].rssi or -999)):
        tag = "  <-- strap" if is_strap(d, ad) else ""
        print(f"{ad.rssi:>4} dBm  {ad.local_name or d.name or '?':<28} {d.address}{tag}")


async def main(seconds: int, out: str, probe_clock: bool = False):
    print("Scanning for the strap (service 6108… or name WHOOP)…")
    device = await BleakScanner.find_device_by_filter(is_strap, timeout=30)
    if not device:
        raise SystemExit("Strap not found. Is it nearby and disconnected from your phone? Try --scan.")
    print(f"Found {device.name} ({device.address})")

    t0 = time.time()
    with open(out, "w") as f:

        def on_notify(channel):
            def handler(_, data: bytearray):
                f.write(json.dumps({"t": round(time.time() - t0, 3), "ch": channel, "hex": bytes(data).hex()}) + "\n")
            return handler

        async with BleakClient(device) as client:
            for uuid, ch in NOTIFY.items():
                try:
                    await client.start_notify(uuid, on_notify(ch))
                except Exception as e:  # battery/HR may be missing on some firmwares
                    print(f"  (no notify on {ch}: {e})")
            seq = 0

            async def send(name: str, payload: bytes = b"\x00", response: bool = False):
                nonlocal seq
                seq += 1
                await client.write_gatt_char(CMD_WRITE, frame(SAFE[name], seq, payload), response=response)
                print(f"→ {name}")
                await asyncio.sleep(0.3)

            await send("GET_BATTERY_LEVEL", response=True)  # bonding write
            if probe_clock:
                # Which GET_CLOCK form does this firmware answer? Nothing else is sent.
                await send("GET_CLOCK", b"")
                await asyncio.sleep(1.5)
                await send("GET_CLOCK", b"\x00")
                print(f"Recording {seconds}s…")
                await asyncio.sleep(seconds)
                print(f"Saved {out}.")
                return
            await send("GET_HELLO_HARVARD")
            await send("REPORT_VERSION_INFO")
            await send("GET_CLOCK", b"\x00")  # firmware 41.x ignores the empty form
            await send("GET_DATA_RANGE")
            await asyncio.sleep(1.5)
            await send("SEND_HISTORICAL_DATA", b"\x00", response=True)
            print(f"Recording {seconds}s (no ack is ever sent: strap keeps its history)…")
            await asyncio.sleep(seconds)
    print(f"Saved {out}. Decode it with: bun tools/decode-capture.ts {out}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--seconds", type=int, default=60)
    ap.add_argument("--out", default="capture.jsonl")
    ap.add_argument("--scan", action="store_true", help="only list nearby devices, no connection")
    ap.add_argument("--probe-clock", action="store_true", help="only try both GET_CLOCK forms")
    a = ap.parse_args()
    asyncio.run(scan_only() if a.scan else main(a.seconds, a.out, a.probe_clock))
