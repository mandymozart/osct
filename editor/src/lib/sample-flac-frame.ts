/** Find the end of the encoded subframes. A valid CRC alone also accepts a zero
 * appended to a valid frame. codec-parser has already checked the frame header and CRCs. */
export function checkFlacFrameSize(data: Uint8Array, samples: number, depth: number, channels: number) {
  const invalid = () => new Error("Incomplete or malformed FLAC frame.");
  let header = 5;
  if (data[4] & 128) {
    // The leading byte gives the length; optional block/rate bytes may also start with 10.
    const leadingOnes = Math.clz32(((~data[4]) & 255) << 24);
    if (leadingOnes < 2 || leadingOnes > 7) throw invalid();
    header += leadingOnes - 1;
  }
  const block = data[2] >>> 4, rate = data[2] & 15;
  header += Number(block === 6) + 2 * Number(block === 7);
  header += Number(rate === 12) + 2 * Number(rate === 13 || rate === 14);
  let bit = (header + 1) * 8; // header CRC
  const end = (data.length - 2) * 8;
  function skip(n: number) {
    bit += n;
    if (bit > end) throw invalid();
  }
  function read(n: number) {
    let value = 0;
    for (let i = 0; i < n; i++) {
      value = value * 2 + ((data[bit >>> 3] >>> (7 - (bit & 7))) & 1);
      skip(1);
    }
    return value;
  }
  function unary() {
    const start = bit;
    while (!read(1)) { /* unary zero run */ }
    return bit - start - 1;
  }
  for (let channel = 0; channel < channels; channel++) {
    if (read(1)) throw invalid();
    const type = read(6);
    const assignment = data[3] >>> 4;
    const side = assignment === 9 ? channel === 0 : (assignment === 8 || assignment === 10) && channel === 1;
    const width = depth + Number(side) - (read(1) ? unary() + 1 : 0);
    if (width < 1) throw invalid();
    if (type < 2) {
      skip(width * (type === 0 ? 1 : samples));
      continue;
    }
    if (type < 8 || (type > 12 && type < 32)) throw invalid();
    const order = type >= 32 ? type - 31 : type - 8;
    skip(order * width);
    if (type >= 32) {
      const precision = read(4) + 1;
      if (precision === 16) throw invalid();
      skip(5 + order * precision);
    }
    const method = read(2), partitions = 2 ** read(4);
    const perPartition = samples / partitions;
    if (method > 1 || !Number.isInteger(perPartition) || perPartition < order) throw invalid();
    for (let p = 0; p < partitions; p++) {
      const count = perPartition - (p === 0 ? order : 0);
      const rice = read(4 + method);
      if (rice === (1 << (4 + method)) - 1) skip(read(5) * count);
      else for (let i = 0; i < count; i++) { unary(); skip(rice); }
    }
  }
  if (read((8 - (bit & 7)) & 7) !== 0 || bit !== end) throw invalid();
}
