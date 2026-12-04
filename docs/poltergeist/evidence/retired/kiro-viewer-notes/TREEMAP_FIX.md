# Treemap Fix Summary

## Problem
The original treemap implementation was broken:
- All rooms were placed in a single row, resulting in thin vertical strips
- Aspect ratios up to 9.19 (and up to 20.68 with certain weightings)
- Rects overflowed bounds (heights summed to 69 when bounds height was 16)

## Solution
Implemented correct squarified treemap algorithm (Bruls, Huizing, van Wijk, 2000):

1. **Normalize values to areas**: Convert weights to actual pixel areas based on bounds
2. **Choose orientation**: Layout rows along the longer dimension
3. **Build rows greedily**: Add items to a row while aspect ratio improves
4. **Recurse**: Layout row, then recurse on remaining space

## Tests (all passing)
- ✓ Areas sum to bounds area within 1e-6 relative error (300 random cases)
- ✓ Every rect lies inside bounds (300 random cases with offsets)
- ✓ No two rects overlap (300 random cases, checking all pairs)
- ✓ Each rect's area is proportional to its weight within 1e-6 (300 random cases)
- ✓ Concrete 8-folder case produces proper squarified layout

## Weighting
Updated `computeRoomLayout` to use the correct weighting formula:
```
weight = sqrt(totalFiles) + 3 * touchedFilesInReplay
```

This balances total file count with actual agent activity in the replay.

## Results
- 8-folder case now produces 2-3 rows instead of 1
- All areas exactly proportional to weights
- All rects stay within bounds
- Reasonable aspect ratios (best achievable with squarified for this data distribution)
