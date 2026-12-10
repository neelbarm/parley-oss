// Ownership: Native waveform source. The iPhone build has no decoder wired yet, so compressed audio keeps flat bars
// until a web or Mac client has played it once (the server keeps the first waveform saved).
export async function decodeAudioPeaks(_url: string): Promise<number[] | null> {
  return null;
}
