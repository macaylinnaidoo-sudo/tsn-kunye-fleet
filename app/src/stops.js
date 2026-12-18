// Stops on the way (loads.via) and how far the driver has got through them.
// The first stop on the way not finished yet: { no, kind, name, lat, lng, note, arrived (time or null), total }.
export function nextStop(job) {
  const via = Array.isArray(job?.via) ? job.via : [];
  const ev = job?.ev ?? [];
  for (let i = 0; i < via.length; i++) {
    const no = i + 1;
    if (ev.some((e) => e.type === 'stop_done' && e.stop_no === no)) continue;
    const a = ev.find((e) => e.type === 'stop_arrived' && e.stop_no === no);
    return { ...via[i], no, arrived: a?.at ?? null, total: via.length };
  }
  return null;
}

