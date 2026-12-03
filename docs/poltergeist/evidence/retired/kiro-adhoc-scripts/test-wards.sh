#!/usr/bin/env bash
# Test concurrent ward creation
set -e

SCRATCH_DIR="/tmp/poltergeist-wards-test-$$"
echo "Testing concurrent ward operations..."
rm -rf "$SCRATCH_DIR"
mkdir -p "$SCRATCH_DIR"
cd "$SCRATCH_DIR"
git init -q

# Initialize poltergeist
<repo>/packages/cli/dist/index.js init > /dev/null 2>&1

# Create 20 wards using the CLI directly (simulating MCP or API calls)
# by directly calling the medium-mcp tool functions
cat > test_wards.js << 'EOF'
import { addWard } from '@poltergeist/medium-mcp'

process.env.POLTERGEIST_ROOT = process.cwd()

async function main() {
  const promises = []
  for (let i = 1; i <= 20; i++) {
    promises.push(addWard({ 
      name: `Concurrent Ward ${i}`, 
      paths: [`dir${i}/`] 
    }))
  }
  
  try {
    await Promise.all(promises)
    console.log('All 20 wards created successfully')
    
    // Read back
    const { readFileSync } = await import('fs')
    const content = readFileSync('.poltergeist/wards.json', 'utf-8')
    const data = JSON.parse(content)
    console.log(`Total wards: ${data.wards.length}`)
    
    // Check hook file
    const hookContent = readFileSync('.kiro/hooks/poltergeist-wards.json', 'utf-8')
    const hook = JSON.parse(hookContent)
    console.log(`Hook matchers: ${hook.hooks.length}`)
    
  } catch (err) {
    console.error('Error:', err.message)
    process.exit(1)
  }
}

main()
EOF

cd <repo>
node "$SCRATCH_DIR/test_wards.js"

cd /
rm -rf "$SCRATCH_DIR"
echo "Ward test complete"
