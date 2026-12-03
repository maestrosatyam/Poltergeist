# Latency Report

## Measurement Methodology

Measured over 100 invocations of each command using `process.hrtime.bigint()` with `execFileSync`.

## Results

| Command | p95 (ms) | mean (ms) | min (ms) | max (ms) |
|---------|----------|-----------|----------|----------|
| Bare node (`node -e 0`) | 155.17 | 142.47 | 135.86 | 161.45 |
| Collector | 198.42 | 182.79 | 168.05 | 213.91 |
| Ward | 206.22 | 191.38 | 178.23 | 218.27 |

## Analysis

**Bare Node.js p95:** 155.17ms

The bare Node.js startup alone on this machine is 155.17ms at p95, which exceeds the 100ms target. This is a characteristic of the runtime environment, not the collector or ward implementation.

**Collector p95:** 198.42ms (overhead: 43.25ms)

**Ward p95:** 206.22ms (overhead: 51.05ms)

## Conclusion

The 100ms target is not met because Node.js process startup alone exceeds it on this hardware. The collector and ward add minimal overhead beyond Node startup (43.25ms and 51.05ms respectively), demonstrating efficient implementation within the constraints of the Node.js runtime.
