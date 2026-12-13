// Aphelion is a circular score with one second of matching material on
// each side. Meet inside the music, well clear of MP3 padding and delay.
const LEAD = 1;
const CYCLE = 144;

type Samples = Pick<AudioBuffer, 'length' | 'sampleRate' | 'numberOfChannels' | 'getChannelData'>;

export function loopScore(buffer: Samples): void {
  const rate = buffer.sampleRate;
  const first = LEAD * rate;
  const last = first + CYCLE * rate;
  if (buffer.length < last) throw new Error('Incomplete music track');

  // The two copies are correlated. Complementary weights keep the level
  // constant while making the last sample a neighbour of the first.
  const fade = Math.round(0.5 * rate);
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const samples = buffer.getChannelData(ch);
    for (let i = 0; i < fade; i++) {
      const weight = 0.5 - 0.5 * Math.cos(Math.PI * i / (fade - 1));
      const j = last - fade + i;
      samples[j] += (samples[first - fade + i] - samples[j]) * weight;
    }
  }
}

export function playScore(ctx: BaseAudioContext, output: AudioNode, buffer: AudioBuffer): void {
  loopScore(buffer);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.loopStart = LEAD;
  source.loopEnd = LEAD + CYCLE;
  const fadeIn = ctx.createGain();
  fadeIn.gain.value = 0;
  fadeIn.gain.setTargetAtTime(1, ctx.currentTime, 0.52);
  source.connect(fadeIn).connect(output);
  source.start(ctx.currentTime, LEAD);
}
