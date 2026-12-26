"""Renders the bundled quiz loops in public/music.

The melodies, arrangements and sounds are original to this project and dedicated to the public domain
under CC0 1.0. Needs Python with NumPy, and FFmpeg:

    python3 scripts/quiz-music.py public/music
"""
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

import numpy as np

RATE = 44_100
rng = np.random.default_rng(7)
STEPS = {"c": 0, "d": 2, "e": 4, "f": 5, "g": 7, "a": 9, "b": 11}


def pitch(name):
    """'f#4' -> frequency in hertz."""
    semitone = STEPS[name[0]] + name.count("#") - name[1:].count("b")
    return 440 * 2 ** ((semitone + 12 * (int(name[-1]) + 1) - 69) / 12)


class Loop:
    """A stereo buffer whose notes ring over the end into the beginning, so it repeats without a break."""

    def __init__(self, bpm, bars, swing=0.0):
        self.beat = 60 / bpm
        self.swing = swing
        self.bars = bars
        self.size = round(bars * 4 * self.beat * RATE)
        self.dry = np.zeros((self.size, 2))
        self.wet = np.zeros((self.size, 2))

    def add(self, beat, sound, gain=1.0, pan=0.0, room=0.15):
        if beat % 1 == 0.5:
            beat += self.swing
        start = round(beat * self.beat * RATE)
        at = (start + np.arange(len(sound))) % self.size
        angle = (pan + 1) * np.pi / 4
        placed = sound[:, None] * gain * np.array([np.cos(angle), np.sin(angle)])
        np.add.at(self.dry, at, placed)
        np.add.at(self.wet, at, placed * room)

    def mix(self):
        length = int(1.4 * RATE)
        tail = rng.normal(size=(length, 2)) * np.exp(-np.arange(length) / RATE * 4.5)[:, None]
        tail = np.apply_along_axis(lambda x: np.convolve(x, np.ones(9) / 9, "same"), 0, tail)
        tail /= np.sqrt((tail ** 2).sum(axis=0))
        padded = np.zeros((self.size, 2))
        padded[:length] = tail[: self.size]
        echo = np.fft.irfft(np.fft.rfft(self.wet, axis=0) * np.fft.rfft(padded, axis=0), n=self.size, axis=0)
        mixed = self.dry + echo
        mixed /= np.abs(mixed).max()
        limited = np.tanh(mixed * 1.5)
        # Bring every loop to about the same loudness.
        return limited * min(0.85, 0.11 / np.sqrt((limited ** 2).mean()))


def clock(seconds):
    return np.arange(round(seconds * RATE)) / RATE


def fade(sound, attack=0.003, release=0.02):
    a, r = max(1, round(attack * RATE)), max(1, round(release * RATE))
    sound[:a] *= np.linspace(0, 1, a)
    sound[-r:] *= np.linspace(1, 0, r)
    return sound


def mallet(note, seconds=0.9):
    t, f = clock(seconds), pitch(note)
    tone = np.sin(2 * np.pi * f * t) * np.exp(-t * 6)
    tone += 0.35 * np.sin(2 * np.pi * f * 3.93 * t) * np.exp(-t * 18)
    tone += 0.12 * np.sin(2 * np.pi * f * 9.2 * t) * np.exp(-t * 45)
    return fade(tone, 0.002)


def bell(note, seconds=1.8):
    t, f = clock(seconds), pitch(note)
    bend = 1.8 * np.exp(-t * 5) * np.sin(2 * np.pi * f * 3.5 * t)
    return fade(np.sin(2 * np.pi * f * t + bend) * np.exp(-t * 2.8), 0.002)


def saw(f, t, harmonics=14, bright=1.0):
    count = max(1, min(harmonics, int(9_000 / f)))
    return sum(np.sin(2 * np.pi * f * k * t) / k ** (2 - bright * 0.8) for k in range(1, count + 1))


def pluck(note, seconds=0.35):
    t, f = clock(seconds), pitch(note)
    body = sum(np.sin(2 * np.pi * f * k * t) / k * np.exp(-t * (7 + 5 * k)) for k in range(1, 9) if f * k < 12_000)
    return fade(body, 0.002)


def square(note, seconds):
    t, f = clock(seconds), pitch(note)
    vibrato = f * t + 0.004 * f / 5.5 * -np.cos(2 * np.pi * 5.5 * t) * np.minimum(1, t * 4)
    tone = sum(np.sin(2 * np.pi * k * vibrato) / k for k in range(1, 16, 2) if f * k < 9_000)
    return fade(tone * (0.45 + 0.55 * np.exp(-t * 5)), 0.004, 0.03)


def bass(note, seconds):
    t, f = clock(seconds), pitch(note)
    tone = np.sin(2 * np.pi * f * t) + 0.35 * saw(f, t, 8, 0.6) * np.exp(-t * 9)
    return fade(tone * (0.35 + 0.65 * np.exp(-t * 4)), 0.004, 0.04)


def keys(note, seconds):
    t, f = clock(seconds), pitch(note)
    tone = np.sin(2 * np.pi * f * t + 0.9 * np.exp(-t * 3) * np.sin(2 * np.pi * f * 2 * t))
    return fade(tone * np.exp(-t * 1.3) * (1 + 0.12 * np.sin(2 * np.pi * 4.6 * t)), 0.008, 0.12)


def pad(note, seconds):
    t, f = clock(seconds), pitch(note)
    tone = saw(f * 1.003, t, 7, 0.2) + saw(f * 0.997, t, 7, 0.2)
    return fade(tone, 0.35, 0.4)


def kick(seconds=0.28, deep=48):
    t = clock(seconds)
    return fade(np.sin(2 * np.pi * (deep * t + 95 / 32 * (1 - np.exp(-t * 32)))) * np.exp(-t * 13), 0.001)


def noise(seconds, decay, high):
    raw = rng.normal(size=round(seconds * RATE))
    spectrum = np.fft.rfft(raw)
    freq = np.fft.rfftfreq(len(raw), 1 / RATE)
    spectrum *= 1 / (1 + (high / np.maximum(freq, 1)) ** 4) / (1 + (freq / 11_000) ** 4)
    return fade(np.fft.irfft(spectrum, len(raw)) * np.exp(-clock(seconds)[: len(raw)] * decay), 0.001)


def hat():
    return noise(0.07, 60, 6_500) * 0.55


def shaker():
    return fade(noise(0.09, 28, 5_000) * 0.4, 0.02)


def clap():
    return noise(0.2, 24, 1_100) * 0.75


def snap():
    return noise(0.09, 55, 1_900) * 0.8


def block(f=900):
    t = clock(0.09)
    return fade(np.sin(2 * np.pi * f * t) * np.exp(-t * 55), 0.001)


def melody(loop, voice, line, step, gain, pan=0.0, room=0.2, length=None):
    """'.' rests and '-' holds the preceding note. One entry per step."""
    entries = line.split()
    assert len(entries) * step == loop.bars * 4, (len(entries) * step, loop.bars * 4)
    for i, note in enumerate(entries):
        if note in ".-":
            continue
        held = 1
        while i + held < len(entries) and entries[i + held] == "-":
            held += 1
        seconds = held * step * loop.beat * 0.95 if length is None else length
        loop.add(i * step, voice(note, seconds), gain, pan, room)


def raetselrunde():
    """Curious marimba figure in A minor over plucked chords."""
    loop = Loop(112, 16)
    chords = [("a2", "a3 c4 e4"), ("a2", "a3 c4 e4"), ("d2", "a3 d4 f4"), ("d2", "a3 d4 f4"),
              ("g2", "g3 b3 d4"), ("g2", "g3 b3 d4"), ("c3", "g3 c4 e4"), ("e2", "g#3 b3 e4"),
              ("f2", "a3 c4 f4"), ("f2", "a3 c4 f4"), ("d2", "a3 d4 f4"), ("d2", "a3 d4 f4"),
              ("e2", "g#3 b3 e4"), ("e2", "g#3 b3 d4"), ("a2", "a3 c4 e4"), ("e2", "g#3 b3 e4")]
    melody(loop, mallet, """
        a4 . c5 . e5 . d5 c5   b4 c5 . a4 . . . .    d5 . f5 . a5 . g5 f5   e5 f5 . d5 . . . .
        g5 . f5 . d5 . b4 .    d5 . b4 . g4 . . .    c5 . e5 . g5 . e5 .    g#5 . e5 . b4 . . .
        a5 . g5 . f5 . c5 .    f5 . e5 f5 . . c5 .   d5 . f5 . a5 . f5 .    d5 e5 f5 . . . d5 .
        e5 . b4 . e5 . g#5 .   b5 . a5 . g#5 . e5 .  a5 . e5 . c5 . a4 .    b4 . . . e4 . g#4 .""", 0.5, 0.5, 0.1, 0.3, 0.9)
    for bar, (root, chord) in enumerate(chords):
        at = bar * 4
        for beat in (0, 2):
            loop.add(at + beat, bass(root, 0.45), 0.5, room=0.03)
        loop.add(at + 3.5, bass(root, 0.2), 0.3, room=0.03)
        for beat in (1, 3):
            for note, pan in zip(chord.split(), (-0.5, -0.3, -0.1)):
                loop.add(at + beat, pluck(note), 0.16, pan)
            loop.add(at + beat, snap(), 0.17, 0.2)
        for beat in range(4):
            loop.add(at + beat, block(1_150 if beat % 2 else 820), 0.09, 0.45, 0.25)
        if bar >= 8:
            for half in range(8):
                loop.add(at + half / 2, shaker(), 0.16 if half % 2 else 0.09, -0.4)
    return loop


def denkpause():
    """Relaxed swung electric keys with a soft beat."""
    loop = Loop(84, 12, swing=0.12)
    chords = [("f2", "a3 c4 e4 g4"), ("e2", "g3 b3 d4 f#4"), ("d2", "f3 a3 c4 e4"), ("g2", "f3 a3 b3 d4"),
              ("c3", "e3 g3 b3 d4"), ("a2", "g3 c4 e4 g4"), ("d2", "f3 a3 c4 e4"), ("g2", "f3 b3 d4 e4"),
              ("f2", "a3 c4 e4 g4"), ("g2", "a3 b3 d4 f4"), ("a2", "g3 c4 e4 g4"), ("g2", "f3 a3 b3 d4")]
    melody(loop, bell, """
        . . e5 g5 . c5 . .     . . d5 f#5 . b4 . .    . . c5 e5 . a4 . c5    b4 . . . . . . .
        . . e5 g5 . b5 . .     a5 . g5 . e5 . . .     . . f5 e5 . c5 . a4    d5 . . . b4 . . .
        . . g5 . e5 . c5 .     . . f5 . d5 . b4 .     e5 . . c5 . . a4 .     b4 . d5 . . . . .""", 0.5, 0.2, 0.25, 0.45, 1.8)
    for bar, (root, chord) in enumerate(chords):
        at = bar * 4
        for note, pan in zip(chord.split(), (-0.35, -0.12, 0.12, 0.35)):
            loop.add(at, keys(note, 1.75 * loop.beat), 0.17, pan, 0.25)
            loop.add(at + 2.5, keys(note, 1.2 * loop.beat), 0.12, pan, 0.25)
        loop.add(at, bass(root, 1.3 * loop.beat), 0.45, room=0.03)
        loop.add(at + 2.5, bass(root, 0.9 * loop.beat), 0.35, room=0.03)
        loop.add(at, kick(), 0.5, room=0.02)
        loop.add(at + 2.5, kick(), 0.38, room=0.02)
        loop.add(at + 1, snap(), 0.3, 0.05, 0.3)
        loop.add(at + 3, snap(), 0.32, 0.05, 0.3)
        for half in range(8):
            loop.add(at + half / 2, hat(), 0.13 if half % 2 else 0.2, -0.3, 0.05)
    return loop


def kopfnicker():
    """Funky bass riff with claps and short chords."""
    loop = Loop(118, 16)
    roots = ["d", "d", "g", "a", "d", "d", "g", "a", "b", "b", "g", "g", "e", "e", "a", "a"]
    minor = {"d": "f3 a3 c4", "g": "g3 b3 f4", "a": "g3 c#4 e4", "b": "f3 b3 d4", "e": "g3 b3 d4"}
    minor["b"] = "f3 bb3 d4"
    for bar, root in enumerate(roots):
        at = bar * 4
        low = "bb1" if root == "b" else f"{root}2"
        high = low[:-1] + str(int(low[-1]) + 1)
        for step, note, gain in ((0, low, .55), (.75, low, .4), (1.5, high, .4), (2, low, .5), (2.75, high, .35), (3.25, low, .4), (3.5, high, .35)):
            loop.add(at + step, bass(note, 0.2), gain, room=0.02)
        for beat in range(4):
            loop.add(at + beat, kick(), 0.5, room=0.02)
        for beat in (1, 3):
            loop.add(at + beat, clap(), 0.33, 0, 0.25)
        for quarter in range(16):
            loop.add(at + quarter / 4, hat(), (0.17, 0.07, 0.22, 0.07)[quarter % 4], 0.3, 0.04)
        for step in (0.5, 1.75, 2.5):
            for note, pan in zip(minor[root].split(), (-0.55, -0.4, -0.25)):
                loop.add(at + step, pluck(note, 0.22), 0.19, pan, 0.2)
    melody(loop, pluck, """
        d5 . f5 . g5 . a5 .    . . c6 . a5 . . .      g5 . a5 g5 f5 . d5 .   e5 . . . c#5 . . .
        d5 . f5 . g5 . a5 .    . . d6 . c6 . a5 .     g5 . f5 . d5 . f5 .    e5 . c#5 . a4 . . .
        bb5 . . a5 . . f5 .    d5 . f5 . bb5 . . .    b5 . . a5 . . g5 .     d5 . g5 . b5 . . .
        e5 . g5 . b5 . . .     d6 . b5 . g5 . e5 .    c#5 . e5 . g5 . a5 .   c#6 . a5 . e6 . . .""", 0.5, 0.42, 0.2, 0.35, 0.45)
    return loop


def endspurt():
    """Fast game-console style chase in E minor."""
    loop = Loop(144, 16)
    chords = [("e", "e4 g4 b4"), ("e", "e4 g4 b4"), ("c", "e4 g4 c5"), ("d", "f#4 a4 d5")] * 2 + \
             [("a", "e4 a4 c5"), ("b", "f#4 b4 d5"), ("c", "e4 g4 c5"), ("d", "f#4 a4 d5"),
              ("a", "e4 a4 c5"), ("c", "e4 g4 c5"), ("b", "d#4 f#4 b4"), ("b", "d#4 f#4 a4")]
    melody(loop, square, """
        e5 - b4 e5 g5 - f#5 e5   b5 - - a5 g5 f#5 e5 .    g5 - e5 g5 c6 - b5 g5   a5 - f#5 - d5 - . .
        e5 - b4 e5 g5 - f#5 e5   b5 - - c6 b5 a5 g5 .     c6 - b5 - g5 - e5 -      f#5 - a5 - d6 - . .
        c6 - - b5 a5 - e5 -      d6 - - c#6 b5 - f#5 -    e6 - d6 - c6 - g5 -     f#5 g5 a5 b5 c6 - d6 -
        c6 - - b5 a5 - c6 -      b5 - - g5 e5 - g5 -      b5 - a5 - f#5 - d#5 -    b5 - - - . . . .""", 0.5, 0.2, 0.1, 0.25)
    for bar, (root, chord) in enumerate(chords):
        at = bar * 4
        low = f"{root}{1 if root in 'ab' else 2}"
        notes = chord.split()
        for half in range(8):
            loop.add(at + half / 2, bass(low, 0.17), 0.45 if half % 2 == 0 else 0.33, room=0.02)
        for quarter in range(16):
            loop.add(at + quarter / 4, pluck(notes[(0, 1, 2, 1)[quarter % 4]], 0.16), 0.15, -0.45, 0.2)
            loop.add(at + quarter / 4, hat(), 0.18 if quarter % 4 == 2 else 0.07, 0.35, 0.04)
        for beat in (0, 1.5, 2):
            loop.add(at + beat, kick(deep=52), 0.5, room=0.02)
        for beat in (1, 3):
            loop.add(at + beat, clap(), 0.36, 0, 0.2)
    return loop


def main(target):
    target.mkdir(parents=True, exist_ok=True)
    for name, compose in (("raetselrunde", raetselrunde), ("denkpause", denkpause), ("kopfnicker", kopfnicker), ("endspurt", endspurt)):
        audio = (compose().mix() * 32_767).astype("<i2")
        with tempfile.NamedTemporaryFile(suffix=".wav") as raw:
            with wave.open(raw.name, "wb") as out:
                out.setnchannels(2)
                out.setsampwidth(2)
                out.setframerate(RATE)
                out.writeframes(audio.tobytes())
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", raw.name, "-map_metadata", "-1",
                            "-metadata", f"title={name}", "-metadata", "copyright=CC0 1.0", "-c:a", "libmp3lame", "-b:a", "112k",
                            str(target / f"{name}.mp3")], check=True)
        print(name, round(len(audio) / RATE, 1), "s")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
