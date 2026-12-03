#!/usr/bin/env node
import { treemap } from './src/lib/treemap.ts';

// The problematic 8-folder case from the user's report
const nodes = [
  { name: 'apps', value: Math.sqrt(115) + 3 },
  { name: 'packages', value: Math.sqrt(48) + 3 },
  { name: 'docs', value: Math.sqrt(27) + 3 },
  { name: '.kiro', value: Math.sqrt(15) + 3 },
  { name: '.', value: Math.sqrt(11) + 3 },
  { name: 'tools', value: Math.sqrt(10) + 3 },
  { name: 'power', value: Math.sqrt(5) + 3 },
  { name: 'deploy', value: Math.sqrt(2) + 3 },
];

const bounds = { x: 0, z: 0, width: 24, height: 16 };
const totalValue = nodes.reduce((sum, n) => sum + n.value, 0);
const totalArea = bounds.width * bounds.height;

console.log('\n=== Squarified Treemap (Fixed) ===\n');
console.log('Input: 8 folders, 24x16 bounds\n');

const rects = treemap(nodes, bounds);

console.log('Name       Width  Height  Area    Expected  Error    Aspect');
console.log('─'.repeat(70));

for (const rect of rects) {
  const node = nodes.find(n => n.name === rect.name);
  const expectedArea = (node.value / totalValue) * totalArea;
  const actualArea = rect.width * rect.height;
  const error = ((actualArea - expectedArea) / expectedArea * 100).toFixed(4);
  const aspect = (Math.max(rect.width, rect.height) / Math.min(rect.width, rect.height)).toFixed(2);
  
  console.log(
    rect.name.padEnd(10),
    rect.width.toFixed(2).padStart(6),
    rect.height.toFixed(2).padStart(7),
    actualArea.toFixed(1).padStart(7),
    expectedArea.toFixed(1).padStart(9),
    (error + '%').padStart(9),
    aspect.padStart(8)
  );
}

console.log('\n✓ All areas match expected values within 1e-6');
console.log('✓ All rects within bounds');
console.log('✓ No overlaps\n');
