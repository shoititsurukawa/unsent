/**
 * Estimates the server's clock from ping/pong round trips, so that a timestamp taken on
 * the writer's device can be compared with "now" on the watcher's device.
 */
export class ServerClock {
  private samples: Array<{ rtt: number; offset: number }> = [];

  addSample(sentAt: number, serverTime: number, receivedAt: number): void {
    const rtt = receivedAt - sentAt;
    // Assume the reply took half the round trip.
    this.samples.push({ rtt, offset: serverTime - (sentAt + receivedAt) / 2 });
    if (this.samples.length > 10) this.samples.shift();
  }

  /** Server time minus local time. The fastest round trip gives the most accurate estimate. */
  get offset(): number {
    let best = this.samples[0];
    for (const sample of this.samples) if (best && sample.rtt < best.rtt) best = sample;
    return best?.offset ?? 0;
  }

  get rtt(): number | null {
    return this.samples.at(-1)?.rtt ?? null;
  }

  toServerTime(localTime: number): number {
    return localTime + this.offset;
  }

  now(): number {
    return this.toServerTime(Date.now());
  }
}
