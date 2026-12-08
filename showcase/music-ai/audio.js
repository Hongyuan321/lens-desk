'use strict';
const MusicAudio = (() => {
  const hz = note => 440 * 2 ** ((note - 69) / 12);
  const cache = new Map();

  function voice(context, output, { note, at, duration, volume, type = 'sine', pan = 0, attack = .028 }) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const stereo = context.createStereoPanner();
    oscillator.type = type;
    oscillator.frequency.value = hz(note);
    stereo.pan.value = pan;
    gain.gain.setValueAtTime(.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + attack);
    gain.gain.exponentialRampToValueAtTime(.0001, at + duration);
    oscillator.connect(gain).connect(stereo).connect(output);
    oscillator.start(at);
    oscillator.stop(at + duration);
  }

  async function render(track) {
    const beat = 60 / track.bpm;
    const context = new OfflineAudioContext(2, Math.ceil((16 * beat + .35) * 24000), 24000);
    const output = context.createBiquadFilter();
    output.type = 'lowpass';
    output.frequency.value = track.texture === 'ambient' ? 980 : 2650;
    output.connect(context.destination);
    const notes = track.mood === 'dream' || track.id === 'work' ? [0, 3, 7, 10] : [0, 4, 7, 11];

    track.chords.forEach((shift, bar) => {
      const at = bar * 4 * beat;
      const root = track.root + shift;
      notes.forEach((interval, position) => voice(context, output, {
        note: root + interval, at: at + position * .04, duration: beat * 4.12,
        volume: .032, attack: track.texture === 'ambient' ? .5 : .17, pan: (position - 1.5) * .35
      }));
      for (const count of track.texture === 'pulse' ? [0, 1, 2, 3] : [0, 2]) {
        voice(context, output, { note: root - 24, at: at + count * beat, duration: beat * .85, volume: .12, type: 'triangle' });
      }
      const motifBeats = track.texture === 'ambient' ? [.75, 2.4] : [.25, 1, 1.75, 2.5, 3.15];
      motifBeats.forEach((position, index) => voice(context, output, {
        note: track.root + 12 + track.motif[(bar * 2 + index) % track.motif.length], at: at + position * beat,
        duration: beat * (track.texture === 'ambient' ? 1.6 : .85), volume: .105 - index * .009,
        type: track.texture === 'keys' ? 'triangle' : 'sine', pan: index % 2 ? .31 : -.29
      }));
    });
    return context.startRendering();
  }

  function buffer(track) {
    if (!cache.has(track.id)) cache.set(track.id, render(track).catch(error => {
      cache.delete(track.id);
      throw error;
    }));
    return cache.get(track.id);
  }

  return { buffer };
})();
