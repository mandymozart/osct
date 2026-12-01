# D3 proposal for SCUTOONS review

OSCT sound uses typed, directed Interface ports. This proposal describes a possible SCUTOONS signal/spore vocabulary; it does not change either runtime.

| Signal | Example output | Compatible input | Assignment |
| --- | --- | --- | --- |
| Audio | Sampler audio | Bus input | Continuous audio stream. Multiple cables mix where the inlet accepts many. |
| Control | LFO output | Sampler pitch | Numeric signal. Each cable carries its own depth and optional destination range and curve. |
| Event | Named event or trigger output | Sampler trigger | Discrete occurrence. Preserve any authored node address on the source. |

Allow one modulator output to feed multiple spore inputs. Represent each assignment as a separate cable with its own destination, depth, range and curve. Removing the pitch cable should leave another cable from that LFO to pan intact. The input's declared cardinality determines whether a second source can attach.

Owner review concerns the three signal kinds, input cardinality and per-cable assignment data. External submission is a separate coordination step.
